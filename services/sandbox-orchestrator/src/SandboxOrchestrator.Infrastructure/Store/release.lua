-- Quota release (data-model.md §4). KEYS: 1 active, 2 started, 3 waiting.
-- ARGV: 1 run ID, 2 mode: "unreserve" (never queued: not counted either), "started" (no longer
-- waiting) or "finished" (neither active nor waiting; still counted for the hour, FR-031).
local id, mode = ARGV[1], ARGV[2]
redis.call('ZREM', KEYS[3], id)
if mode == 'started' then
  return 1
end
redis.call('SREM', KEYS[1], id)
if mode == 'unreserve' then
  redis.call('ZREM', KEYS[2], id)
  redis.call('DEL', 'sbx:hold:' .. id)
end
return 1
