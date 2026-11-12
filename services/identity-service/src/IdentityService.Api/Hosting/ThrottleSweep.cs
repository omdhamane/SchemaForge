using IdentityService.Application;

namespace IdentityService.Api.Hosting;

/// <summary>
/// Deletes throttling rows older than one hour, every ten minutes (research R7). The longest
/// window is one hour (sign-up), so nothing still needed is removed.
/// </summary>
public sealed class ThrottleSweep(IThrottleStore store, TimeProvider clock) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(10);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(Interval, clock);
        while (await timer.WaitForNextTickAsync(stoppingToken).ConfigureAwait(false))
        {
            try
            {
                await store.SweepAsync(clock.GetUtcNow() - TimeSpan.FromHours(1), stoppingToken).ConfigureAwait(false);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // The database may be briefly unavailable; the next tick tries again.
            }
        }
    }
}
