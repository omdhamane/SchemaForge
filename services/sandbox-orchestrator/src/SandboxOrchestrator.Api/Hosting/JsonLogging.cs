using System.Globalization;
using System.Text.Json;

namespace SandboxOrchestrator.Api.Hosting;

/// <summary>Where JSON log lines go: stdout in the stack, a captured writer in tests.</summary>
public sealed class LogSink(TextWriter writer)
{
    public TextWriter Writer { get; } = writer;
}

/// <summary>
/// One JSON object per line (Constitution VII.2), the same shape as the gateway and the schema
/// engine: <c>time</c>, <c>level</c>, <c>msg</c>, <c>service</c>, <c>correlationId</c>, plus the
/// message's named values. Exceptions are reduced to their type name, so their messages (which may
/// hold user input) are never written.
/// </summary>
public sealed class JsonLineLoggerProvider(LogSink sink, string service, TimeProvider clock)
    : ILoggerProvider, ISupportExternalScope
{
    private IExternalScopeProvider _scopes = new LoggerExternalScopeProvider();

    public ILogger CreateLogger(string categoryName) => new JsonLineLogger(this, categoryName);

    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;

    public void Dispose()
    {
    }

    private sealed class JsonLineLogger(JsonLineLoggerProvider provider, string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => provider._scopes.Push(state);

        public bool IsEnabled(LogLevel logLevel) => logLevel != LogLevel.None;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            ArgumentNullException.ThrowIfNull(formatter);
            using var buffer = new MemoryStream();
            using (var json = new Utf8JsonWriter(buffer))
            {
                json.WriteStartObject();
                json.WriteString("time", provider.ClockNow().ToString("yyyy-MM-ddTHH:mm:ss.fffZ", CultureInfo.InvariantCulture));
                json.WriteString("level", LevelName(logLevel));
                json.WriteString("msg", formatter(state, null));
                json.WriteString("service", provider.ServiceName);
                json.WriteString("logger", category);
                var written = new HashSet<string>(StringComparer.Ordinal) { "time", "level", "msg", "service", "logger" };
                provider._scopes.ForEachScope((scope, writer) => WritePairs(writer, scope, written), json);
                WritePairs(json, state, written);
                if (exception is not null)
                {
                    json.WriteString("errorType", exception.GetType().FullName);
                }

                json.WriteEndObject();
            }

            var line = System.Text.Encoding.UTF8.GetString(buffer.ToArray());
            lock (provider.Sink.Writer)
            {
                provider.Sink.Writer.WriteLine(line);
                provider.Sink.Writer.Flush();
            }
        }

        private static void WritePairs(Utf8JsonWriter json, object? values, HashSet<string> written)
        {
            if (values is not IEnumerable<KeyValuePair<string, object?>> pairs)
            {
                return;
            }

            foreach (var (key, value) in pairs)
            {
                if (key == "{OriginalFormat}" || !written.Add(key))
                {
                    continue;
                }

                switch (value)
                {
                    case null:
                        json.WriteNull(key);
                        break;
                    case int or long or double or decimal or float or short:
                        json.WriteNumber(key, Convert.ToDouble(value, CultureInfo.InvariantCulture));
                        break;
                    case bool flag:
                        json.WriteBoolean(key, flag);
                        break;
                    default:
                        json.WriteString(key, Convert.ToString(value, CultureInfo.InvariantCulture));
                        break;
                }
            }
        }

        private static string LevelName(LogLevel level) => level switch
        {
            LogLevel.Trace or LogLevel.Debug => "debug",
            LogLevel.Information => "info",
            LogLevel.Warning => "warn",
            _ => "error",
        };
    }

    private LogSink Sink => sink;

    private string ServiceName => service;

    private DateTimeOffset ClockNow() => clock.GetUtcNow();
}
