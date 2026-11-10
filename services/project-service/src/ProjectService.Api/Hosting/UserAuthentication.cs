using System.Globalization;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using ProjectService.Domain;
using ProjectService.Infrastructure.Tokens;

namespace ProjectService.Api.Hosting;

/// <summary>
/// Verifies the user's access token on every request except <c>/health/*</c>, after the
/// service-credential check (FR-041, FR-042, IV.1; research R4). ES256 only, issuer
/// <c>schemaforge-identity</c>, audience <c>schemaforge-api</c>, 30 s clock skew, key from the
/// JWKS file. The verified subject becomes the request's <see cref="OwnerId"/>; nothing a client
/// sends is used as the owner.
/// </summary>
public sealed partial class UserAuthenticationMiddleware
{
    private const string OwnerKey = "sf.owner";
    private readonly RequestDelegate _next;
    private readonly JsonWebTokenHandler _handler = new();
    private readonly TokenValidationParameters _parameters;

    public UserAuthenticationMiddleware(RequestDelegate next, JwksFileKeyResolver keys)
    {
        _next = next;
        _parameters = new TokenValidationParameters
        {
            ValidIssuer = "schemaforge-identity",
            ValidAudience = "schemaforge-api",
            ValidAlgorithms = [SecurityAlgorithms.EcdsaSha256],
            ClockSkew = TimeSpan.FromSeconds(30),
            RequireExpirationTime = true,
            RequireSignedTokens = true,
            IssuerSigningKeyResolver = (_, _, kid, _) => keys.Resolve(kid),
        };
    }

    /// <summary>The verified owner of the current request.</summary>
    public static OwnerId Owner(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        return context.Items[OwnerKey] is OwnerId owner
            ? owner
            : throw new InvalidOperationException("The request has no verified owner.");
    }

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (context.Request.Path.StartsWithSegments("/health", StringComparison.Ordinal))
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        var header = context.Request.Headers.Authorization;
        var value = header.Count == 1 ? header[0] : null;
        if (value is null || !value.StartsWith("Bearer ", StringComparison.Ordinal) || value.Length <= 7)
        {
            await ErrorEnvelope.WriteAsync(context, StatusCodes.Status401Unauthorized, "NOT_SIGNED_IN").ConfigureAwait(false);
            return;
        }

        var result = await _handler.ValidateTokenAsync(value[7..], _parameters).ConfigureAwait(false);
        var owner = result.IsValid ? OwnerId.FromVerifiedSubject(result.ClaimsIdentity.FindFirst("sub")?.Value) : null;
        if (owner is null)
        {
            var code = result.Exception is SecurityTokenExpiredException ? "TOKEN_EXPIRED" : "NOT_SIGNED_IN";
            await ErrorEnvelope.WriteAsync(context, StatusCodes.Status401Unauthorized, code).ConfigureAwait(false);
            return;
        }

        context.Items[OwnerKey] = owner.Value;
        await _next(context).ConfigureAwait(false);
    }
}

/// <summary>Security log lines of project-service (FR-045, contracts/api.md §6).</summary>
public static partial class SecurityLog
{
    // The message is the event name; the values are separate JSON fields.
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Warning, Message = "jwks_unavailable")]
    public static partial void JwksUnavailable(ILogger logger, string path);

    [LoggerMessage(Level = LogLevel.Warning, Message = "project_access_refused")]
    public static partial void ProjectAccessRefused(ILogger logger, Guid userId, string projectId);
#pragma warning restore SYSLIB1015

    /// <summary>The reload interval from <c>SF_JWKS_RELOAD_SECONDS</c> (default 5, 0 allowed in tests).</summary>
    public static TimeSpan ReloadInterval(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        return int.TryParse(configuration["SF_JWKS_RELOAD_SECONDS"], NumberStyles.None, CultureInfo.InvariantCulture, out var seconds)
            ? TimeSpan.FromSeconds(seconds)
            : TimeSpan.FromSeconds(5);
    }
}
