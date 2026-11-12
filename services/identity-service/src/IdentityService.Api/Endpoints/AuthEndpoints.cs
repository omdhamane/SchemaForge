using System.Globalization;
using System.Text.Json;
using IdentityService.Api.Hosting;
using IdentityService.Application;
using IdentityService.Infrastructure.Tokens;
using Microsoft.IdentityModel.Tokens;

namespace IdentityService.Api.Endpoints;

/// <summary>
/// The identity API (packages/contracts/openapi/identity.v1.yaml; contracts/api.md §3). The
/// renewal token travels only in the <c>sf_session</c> cookie (HttpOnly, Secure, SameSite=Strict,
/// Path=/api/v1/auth; research R5); the access token only in response bodies.
/// </summary>
public static partial class AuthEndpoints
{
    public const string CookieName = "sf_session";
    public const string CookiePath = "/api/v1/auth";
    public const string ClientAddressHeader = "X-SF-Client-Address";

    private sealed record CredentialsBody(JsonElement? Email, JsonElement? Password);

    public static void Map(IEndpointRouteBuilder endpoints)
    {
        var auth = endpoints.MapGroup("/api/v1/auth");
        auth.MapPost("/sign-up", SignUpAsync);
        auth.MapPost("/sign-in", SignInAsync);
        auth.MapPost("/refresh", RefreshAsync);
        auth.MapPost("/sign-out", SignOutAsync);
        auth.MapGet("/me", MeAsync);
    }

    private static async Task<IResult> SignUpAsync(HttpContext context, CredentialsBody body, AuthService auth, ILoggerFactory logs)
    {
        if (!TryRead(body, out var email, out var password))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED");
        }

        var client = ClientAddress(context);
        var result = await auth.SignUpAsync(email, password, client, context.RequestAborted).ConfigureAwait(false);
        var logger = logs.CreateLogger("IdentityService.Security");
        if (result.Error is AuthError.SignUpLimited)
        {
            LogSignUpLimited(logger, client);
        }

        if (!result.Succeeded)
        {
            return Error(context, result);
        }

        LogSignUp(logger, result.UserId!.Value);
        return Session(context, result.Grant!, StatusCodes.Status201Created);
    }

    private static async Task<IResult> SignInAsync(HttpContext context, CredentialsBody body, AuthService auth, ILoggerFactory logs)
    {
        if (!TryRead(body, out var email, out var password))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status422UnprocessableEntity, "VALIDATION_FAILED");
        }

        var client = ClientAddress(context);
        var result = await auth.SignInAsync(email, password, client, context.RequestAborted).ConfigureAwait(false);
        var logger = logs.CreateLogger("IdentityService.Security");
        switch (result.Error)
        {
            case null:
                LogSignInSucceeded(logger, result.UserId!.Value);
                return Session(context, result.Grant!, StatusCodes.Status200OK);
            case AuthError.SignInLocked:
                LogSignInLocked(logger, result.EmailKey!, client);
                break;
            default:
                LogSignInFailed(logger, result.EmailKey!, client);
                break;
        }

        return Error(context, result);
    }

    private static async Task<IResult> RefreshAsync(HttpContext context, AuthService auth)
    {
        var result = await auth.RefreshAsync(context.Request.Cookies[CookieName], context.RequestAborted).ConfigureAwait(false);
        if (!result.Succeeded)
        {
            ClearCookie(context);
            return Error(context, result);
        }

        return Session(context, result.Grant!, StatusCodes.Status200OK);
    }

    private static async Task<IResult> SignOutAsync(HttpContext context, AuthService auth, ILoggerFactory logs)
    {
        var result = await auth.SignOutAsync(context.Request.Cookies[CookieName], context.RequestAborted).ConfigureAwait(false);
        var logger = logs.CreateLogger("IdentityService.Security");
        if (result.UserId is { } userId)
        {
            LogSignedOut(logger, userId);
        }

        ClearCookie(context);
        return Results.NoContent();
    }

    private static async Task<IResult> MeAsync(HttpContext context, AuthService auth, Es256TokenIssuer tokens)
    {
        var header = context.Request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer ", StringComparison.Ordinal) || header.Length <= 7)
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status401Unauthorized, "NOT_SIGNED_IN");
        }

        var validation = await tokens.ValidateAsync(header[7..]).ConfigureAwait(false);
        if (!validation.IsValid)
        {
            var code = validation.Exception is SecurityTokenExpiredException ? "TOKEN_EXPIRED" : "NOT_SIGNED_IN";
            return ErrorEnvelope.Result(context, StatusCodes.Status401Unauthorized, code);
        }

        if (!Guid.TryParse(validation.ClaimsIdentity.FindFirst("sub")?.Value, out var userId))
        {
            return ErrorEnvelope.Result(context, StatusCodes.Status401Unauthorized, "NOT_SIGNED_IN");
        }

        var (result, user) = await auth.GetCurrentUserAsync(userId, context.RequestAborted).ConfigureAwait(false);
        return result.Succeeded
            ? Results.Json(new { id = user!.Id, email = user.Email })
            : ErrorEnvelope.Result(context, StatusCodes.Status401Unauthorized, "NOT_SIGNED_IN");
    }

    /// <summary>Strings within the contract's limits; anything else is a malformed request.</summary>
    private static bool TryRead(CredentialsBody? body, out string email, out string password)
    {
        email = string.Empty;
        password = string.Empty;
        if (body?.Email is not { ValueKind: JsonValueKind.String } e || body.Password is not { ValueKind: JsonValueKind.String } p)
        {
            return false;
        }

        email = e.GetString()!;
        password = p.GetString()!;
        return email.Length <= AuthService.MaxEmailInput && password.Length <= AuthService.MaxPasswordInput;
    }

    /// <summary>
    /// The client address the gateway set (research R7). Trusted because the service-credential
    /// middleware has already accepted the caller as the gateway.
    /// </summary>
    private static string ClientAddress(HttpContext context)
    {
        var value = context.Request.Headers[ClientAddressHeader].ToString();
        return string.IsNullOrWhiteSpace(value) ? "unknown" : value[..Math.Min(value.Length, 64)];
    }

    private static IResult Session(HttpContext context, SessionGrant grant, int status)
    {
        context.Response.Cookies.Append(CookieName, grant.RenewalToken, CookieOptions(grant.SessionExpiresAt - DateTimeOffset.UtcNow));
        context.Response.Headers.CacheControl = "no-store";
        return Results.Json(
            new
            {
                accessToken = grant.Access.Token,
                expiresAt = grant.Access.ExpiresAt.UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ", CultureInfo.InvariantCulture),
                user = new { id = grant.UserId, email = grant.Email },
            },
            statusCode: status);
    }

    private static void ClearCookie(HttpContext context) =>
        context.Response.Cookies.Append(CookieName, string.Empty, CookieOptions(TimeSpan.Zero));

    private static CookieOptions CookieOptions(TimeSpan maxAge) => new()
    {
        HttpOnly = true,
        Secure = true,
        SameSite = SameSiteMode.Strict,
        Path = CookiePath,
        MaxAge = maxAge <= TimeSpan.Zero ? TimeSpan.Zero : TimeSpan.FromSeconds(Math.Round(maxAge.TotalSeconds)),
        IsEssential = true,
    };

    private static IResult Error(HttpContext context, AuthResult result)
    {
        var (status, code, path) = result.Error switch
        {
            AuthError.EmailInvalid => (StatusCodes.Status422UnprocessableEntity, "EMAIL_INVALID", "/email"),
            AuthError.PasswordLength => (StatusCodes.Status422UnprocessableEntity, "PASSWORD_LENGTH", "/password"),
            AuthError.PasswordCommon => (StatusCodes.Status422UnprocessableEntity, "PASSWORD_COMMON", "/password"),
            AuthError.EmailUnavailable => (StatusCodes.Status409Conflict, "EMAIL_UNAVAILABLE", (string?)null),
            AuthError.InvalidCredentials => (StatusCodes.Status401Unauthorized, "INVALID_CREDENTIALS", null),
            AuthError.SignInLocked => (StatusCodes.Status429TooManyRequests, "SIGN_IN_LOCKED", null),
            AuthError.SignUpLimited => (StatusCodes.Status429TooManyRequests, "SIGN_UP_LIMITED", null),
            AuthError.SessionExpired => (StatusCodes.Status401Unauthorized, "SESSION_EXPIRED", null),
            _ => (StatusCodes.Status401Unauthorized, "NOT_SIGNED_IN", null),
        };
        string? message = null;
        if (result.RetryAfterSeconds is { } seconds)
        {
            context.Response.Headers.RetryAfter = seconds.ToString(CultureInfo.InvariantCulture);
            if (result.Error is AuthError.SignInLocked)
            {
                var minutes = Math.Max(1, (int)Math.Ceiling(seconds / 60.0));
                message = string.Create(CultureInfo.InvariantCulture, $"Too many attempts. Try again in {minutes} minute{(minutes == 1 ? string.Empty : "s")}.");
            }
        }

        return ErrorEnvelope.Result(context, status, code, path, message);
    }

    // Security events (FR-045, contracts/api.md §6). The message is the event name; the values are
    // separate JSON fields. Emails, passwords, tokens and cookies are never logged.
#pragma warning disable SYSLIB1015
    [LoggerMessage(Level = LogLevel.Information, Message = "sign_up")]
    private static partial void LogSignUp(ILogger logger, Guid userId);

    [LoggerMessage(Level = LogLevel.Information, Message = "sign_in_succeeded")]
    private static partial void LogSignInSucceeded(ILogger logger, Guid userId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sign_in_failed")]
    private static partial void LogSignInFailed(ILogger logger, string emailKey, string clientAddress);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sign_in_locked")]
    private static partial void LogSignInLocked(ILogger logger, string emailKey, string clientAddress);

    [LoggerMessage(Level = LogLevel.Warning, Message = "sign_up_limited")]
    private static partial void LogSignUpLimited(ILogger logger, string clientAddress);

    [LoggerMessage(Level = LogLevel.Information, Message = "signed_out")]
    private static partial void LogSignedOut(ILogger logger, Guid userId);
#pragma warning restore SYSLIB1015
}
