namespace SandboxOrchestrator.Domain;

/// <summary>
/// The owner of a sandbox run: the <c>sub</c> claim of a verified access token (FR-040, IV.2). There is
/// no public constructor, and no other way in: a project or owner ID sent by the client is never
/// proof of access.
/// </summary>
public readonly record struct OwnerId
{
    private OwnerId(Guid value) => Value = value;

    public Guid Value { get; }

    /// <summary>The owner for a verified token's subject, or null if it isn't a user ID.</summary>
    public static OwnerId? FromVerifiedSubject(string? subject) =>
        Guid.TryParse(subject, out var value) && value != Guid.Empty ? new OwnerId(value) : null;

    public override string ToString() => Value.ToString();
}
