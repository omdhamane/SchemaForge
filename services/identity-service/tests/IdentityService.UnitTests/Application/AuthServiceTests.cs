using IdentityService.Application;
using IdentityService.Domain;
using Microsoft.Extensions.Time.Testing;

namespace IdentityService.UnitTests.Application;

/// <summary>
/// T043: the account use cases against in-memory ports (contracts/api.md §3). The HTTP behaviour
/// is covered again end to end by the integration tests.
/// </summary>
public sealed class AuthServiceTests
{
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 11, 10, 12, 0, 0, TimeSpan.Zero));
    private readonly InMemoryStores _stores = new();
    private readonly AuthService _auth;
    private const string Client = "10.0.0.1";
    private const string GoodPassword = "a very long passphrase 2026";

    public AuthServiceTests()
    {
        _auth = new AuthService(
            _stores, _stores, _stores, new FakeHasher(), new FakeTokens(_clock),
            new PasswordPolicy(new CommonList("passwordpassword")), new ThrottlePolicy(5, 20), _clock);
    }

    private Task<AuthResult> SignUp(string email = "ana@example.com", string password = GoodPassword, string client = Client) =>
        _auth.SignUpAsync(email, password, client, CancellationToken.None);

    private Task<AuthResult> SignIn(string email = "ana@example.com", string password = GoodPassword, string client = Client) =>
        _auth.SignInAsync(email, password, client, CancellationToken.None);

    [Fact]
    public async Task SignUp_CreatesTheAccountAndASession()
    {
        var result = await SignUp(" Ana@Example.com ");
        Assert.True(result.Succeeded);
        var grant = result.Grant!;
        Assert.Equal("Ana@Example.com", grant.Email);
        Assert.Equal(_clock.GetUtcNow().AddDays(7), grant.SessionExpiresAt);
        Assert.Matches("^[A-Za-z0-9_-]{43}$", grant.RenewalToken);
        Assert.Equal("ana@example.com", Assert.Single(_stores.Users).EmailNormalized);
        var session = Assert.Single(_stores.Sessions);
        Assert.Equal(AuthService.TokenHash(grant.RenewalToken), session.TokenHash);
        Assert.Equal(grant.UserId, result.UserId);
    }

    [Theory]
    [InlineData("not-an-email", GoodPassword, AuthError.EmailInvalid)]
    [InlineData("ana@example.com", "short", AuthError.PasswordLength)]
    [InlineData("ana@example.com", "PasswordPassword", AuthError.PasswordCommon)]
    [InlineData("not-an-email", "short", AuthError.EmailInvalid)]
    public async Task SignUp_ValidatesInTheContractOrder(string email, string password, AuthError expected)
    {
        Assert.Equal(expected, (await SignUp(email, password)).Error);
        Assert.Empty(_stores.SignUps);
    }

    [Fact]
    public async Task SignUp_WithATakenEmail_IsUnavailable()
    {
        await SignUp("ana@example.com");
        var again = await SignUp("ANA@example.com ");
        Assert.Equal(AuthError.EmailUnavailable, again.Error);
        Assert.Single(_stores.Users);
    }

    [Fact]
    public async Task SignUp_IsLimitedPerClientPerHour()
    {
        for (var i = 0; i < 5; i++)
        {
            Assert.True((await SignUp($"user{i}@example.com")).Succeeded);
        }

        var limited = await SignUp("user5@example.com");
        Assert.Equal(AuthError.SignUpLimited, limited.Error);
        Assert.Equal(3600, limited.RetryAfterSeconds);
        Assert.True((await SignUp("other@example.com", client: "10.0.0.2")).Succeeded);
        _clock.Advance(TimeSpan.FromHours(1));
        Assert.True((await SignUp("user5@example.com")).Succeeded);
    }

    [Fact]
    public async Task SignIn_WithTheRightPassword_StartsASessionAndClearsFailures()
    {
        await SignUp();
        await SignIn(password: "wrong password here");
        var result = await SignIn(" ANA@example.com");
        Assert.True(result.Succeeded);
        Assert.Equal(12, result.EmailKey!.Length);
        Assert.Empty(_stores.Failures);
        Assert.Equal(2, _stores.Sessions.Count);
    }

    [Fact]
    public async Task SignIn_WrongPasswordAndUnknownEmail_LookTheSame()
    {
        await SignUp();
        var wrong = await SignIn(password: "wrong password here");
        var unknown = await SignIn("nobody@example.com");
        Assert.Equal(AuthError.InvalidCredentials, wrong.Error);
        Assert.Equal(AuthError.InvalidCredentials, unknown.Error);
        Assert.Null(wrong.RetryAfterSeconds);
        Assert.Equal(1, FakeHasher.Verifies);
        Assert.Equal(1, FakeHasher.DummyVerifies);
    }

    [Fact]
    public async Task SignIn_LocksAnEmailAfterFiveFailures_EvenWithTheRightPassword()
    {
        await SignUp();
        for (var i = 0; i < 5; i++)
        {
            Assert.Equal(AuthError.InvalidCredentials, (await SignIn(password: "wrong password here")).Error);
            _clock.Advance(TimeSpan.FromMinutes(1));
        }

        var locked = await SignIn();
        Assert.Equal(AuthError.SignInLocked, locked.Error);
        Assert.Equal(10 * 60, locked.RetryAfterSeconds);
        // A refused attempt is not counted and the lock does not grow.
        Assert.Equal(5, _stores.Failures.Count);
        _clock.Advance(TimeSpan.FromMinutes(10));
        Assert.True((await SignIn()).Succeeded);
    }

    [Fact]
    public async Task SignIn_LocksAnUnknownEmailTheSameWay()
    {
        for (var i = 0; i < 5; i++)
        {
            await SignIn("nobody@example.com");
        }

        Assert.Equal(AuthError.SignInLocked, (await SignIn("NOBODY@example.com")).Error);
    }

    [Fact]
    public async Task SignIn_LocksAClientAfterTwentyFailuresAcrossEmails()
    {
        for (var i = 0; i < 20; i++)
        {
            await SignIn($"user{i}@example.com");
        }

        Assert.Equal(AuthError.SignInLocked, (await SignIn("fresh@example.com")).Error);
        Assert.Equal(AuthError.InvalidCredentials, (await SignIn("fresh@example.com", client: "10.0.0.9")).Error);
    }

    [Fact]
    public async Task Refresh_SlidesTheExpiryAndIssuesANewToken()
    {
        var grant = (await SignUp()).Grant!;
        _clock.Advance(TimeSpan.FromDays(3));
        var refreshed = await _auth.RefreshAsync(grant.RenewalToken, CancellationToken.None);
        Assert.True(refreshed.Succeeded);
        Assert.Equal(_clock.GetUtcNow().AddDays(7), refreshed.Grant!.SessionExpiresAt);
        Assert.Equal(_clock.GetUtcNow().AddDays(7), Assert.Single(_stores.Sessions).ExpiresAt);
        Assert.Equal(grant.RenewalToken, refreshed.Grant.RenewalToken);
        Assert.NotEqual(grant.Access.Token, refreshed.Grant.Access.Token);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("unknown-token")]
    public async Task Refresh_WithoutAValidSession_HasExpired(string? token)
    {
        await SignUp();
        Assert.Equal(AuthError.SessionExpired, (await _auth.RefreshAsync(token, CancellationToken.None)).Error);
    }

    [Fact]
    public async Task Refresh_AfterSevenIdleDays_HasExpired()
    {
        var grant = (await SignUp()).Grant!;
        _clock.Advance(TimeSpan.FromDays(7));
        Assert.Equal(AuthError.SessionExpired, (await _auth.RefreshAsync(grant.RenewalToken, CancellationToken.None)).Error);
    }

    [Fact]
    public async Task SignOut_RevokesTheSessionAndIsIdempotent()
    {
        var grant = (await SignUp()).Grant!;
        var first = await _auth.SignOutAsync(grant.RenewalToken, CancellationToken.None);
        Assert.Equal(grant.UserId, first.UserId);
        Assert.NotNull(Assert.Single(_stores.Sessions).RevokedAt);
        Assert.True((await _auth.SignOutAsync(grant.RenewalToken, CancellationToken.None)).Succeeded);
        Assert.True((await _auth.SignOutAsync(null, CancellationToken.None)).Succeeded);
        Assert.Equal(AuthError.SessionExpired, (await _auth.RefreshAsync(grant.RenewalToken, CancellationToken.None)).Error);
    }

    [Fact]
    public async Task CurrentUser_IsFoundById()
    {
        var grant = (await SignUp()).Grant!;
        var (found, user) = await _auth.GetCurrentUserAsync(grant.UserId, CancellationToken.None);
        Assert.True(found.Succeeded);
        Assert.Equal("ana@example.com", user!.Email);
        var (missing, none) = await _auth.GetCurrentUserAsync(Guid.CreateVersion7(), CancellationToken.None);
        Assert.Equal(AuthError.NotSignedIn, missing.Error);
        Assert.Null(none);
    }

    private sealed class CommonList(params string[] entries) : ICommonPasswordList
    {
        public bool Contains(string lowercase) => entries.Contains(lowercase, StringComparer.Ordinal);
    }

    private sealed class FakeHasher : IPasswordHasher
    {
        [ThreadStatic]
        private static int _verifies;

        [ThreadStatic]
        private static int _dummyVerifies;

        public static int Verifies => _verifies;

        public static int DummyVerifies => _dummyVerifies;

        public FakeHasher()
        {
            _verifies = 0;
            _dummyVerifies = 0;
        }

        public string Hash(string password) => "hash:" + password;

        public bool Verify(string password, string stored)
        {
            _verifies++;
            return stored == "hash:" + password;
        }

        public bool VerifyDummy(string password)
        {
            _dummyVerifies++;
            return false;
        }
    }

    private sealed class FakeTokens(TimeProvider clock) : ITokenIssuer
    {
        private int _count;

        public IssuedToken Issue(Guid userId, Guid sessionId) =>
            new($"token-{userId}-{sessionId}-{++_count}", clock.GetUtcNow().AddMinutes(15));
    }
}

/// <summary>In-memory implementations of the persistence ports.</summary>
internal sealed class InMemoryStores : IUserRepository, ISessionRepository, IThrottleStore
{
    public List<UserRecord> Users { get; } = [];
    public List<SessionRecord> Sessions { get; } = [];
    public List<(byte[] Key, string Client, DateTimeOffset At)> Failures { get; } = [];
    public List<(string Client, DateTimeOffset At)> SignUps { get; } = [];

    public Task<UserRecord?> FindByEmailAsync(string emailNormalized, CancellationToken cancellationToken) =>
        Task.FromResult(Users.FirstOrDefault(u => u.EmailNormalized == emailNormalized));

    public Task<UserRecord?> FindAsync(Guid id, CancellationToken cancellationToken) =>
        Task.FromResult(Users.FirstOrDefault(u => u.Id == id));

    public Task<bool> TryCreateAsync(UserRecord user, CancellationToken cancellationToken)
    {
        if (Users.Any(u => u.EmailNormalized == user.EmailNormalized))
        {
            return Task.FromResult(false);
        }

        Users.Add(user);
        return Task.FromResult(true);
    }

    public Task CreateAsync(SessionRecord session, CancellationToken cancellationToken)
    {
        Sessions.Add(session);
        return Task.CompletedTask;
    }

    public Task<SessionRecord?> FindByTokenHashAsync(byte[] tokenHash, CancellationToken cancellationToken) =>
        Task.FromResult(Sessions.FirstOrDefault(s => s.TokenHash.AsSpan().SequenceEqual(tokenHash)));

    public Task TouchAsync(Guid id, DateTimeOffset lastUsedAt, DateTimeOffset expiresAt, CancellationToken cancellationToken)
    {
        var index = Sessions.FindIndex(s => s.Id == id);
        Sessions[index] = Sessions[index] with { LastUsedAt = lastUsedAt, ExpiresAt = expiresAt };
        return Task.CompletedTask;
    }

    public Task RevokeAsync(Guid id, DateTimeOffset revokedAt, CancellationToken cancellationToken)
    {
        var index = Sessions.FindIndex(s => s.Id == id);
        Sessions[index] = Sessions[index] with { RevokedAt = revokedAt };
        return Task.CompletedTask;
    }

    public Task<IReadOnlyList<DateTimeOffset>> EmailFailuresAsync(byte[] emailKey, DateTimeOffset since, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<DateTimeOffset>>(Failures.Where(f => f.Key.AsSpan().SequenceEqual(emailKey) && f.At >= since).Select(f => f.At).ToList());

    public Task<IReadOnlyList<DateTimeOffset>> ClientFailuresAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<DateTimeOffset>>(Failures.Where(f => f.Client == clientAddress && f.At >= since).Select(f => f.At).ToList());

    public Task RecordFailureAsync(byte[] emailKey, string clientAddress, DateTimeOffset at, CancellationToken cancellationToken)
    {
        Failures.Add((emailKey, clientAddress, at));
        return Task.CompletedTask;
    }

    public Task ClearEmailFailuresAsync(byte[] emailKey, CancellationToken cancellationToken)
    {
        Failures.RemoveAll(f => f.Key.AsSpan().SequenceEqual(emailKey));
        return Task.CompletedTask;
    }

    public Task<IReadOnlyList<DateTimeOffset>> SignUpAttemptsAsync(string clientAddress, DateTimeOffset since, CancellationToken cancellationToken) =>
        Task.FromResult<IReadOnlyList<DateTimeOffset>>(SignUps.Where(s => s.Client == clientAddress && s.At >= since).Select(s => s.At).ToList());

    public Task RecordSignUpAttemptAsync(string clientAddress, DateTimeOffset at, CancellationToken cancellationToken)
    {
        SignUps.Add((clientAddress, at));
        return Task.CompletedTask;
    }

    public Task SweepAsync(DateTimeOffset before, CancellationToken cancellationToken)
    {
        Failures.RemoveAll(f => f.At < before);
        SignUps.RemoveAll(s => s.At < before);
        return Task.CompletedTask;
    }
}
