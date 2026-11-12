-- Compare-and-set of a run's record (data-model.md §3, §5; research R16). Applies the new record
-- only if the stored one is still exactly the expected one, so a duplicate, late or out-of-order
-- worker event changes nothing (Constitution III.5).
-- KEYS: 1 run, 2 script, 3 warnings, 4 log, 5 result
-- ARGV: 1 expected record, 2 next record, 3 TTL in ms, 4 log ("" = keep), 5 result ("" = none)
if redis.call('GET', KEYS[1]) ~= ARGV[1] then
  return 0
end
local ttl = tonumber(ARGV[3])
redis.call('SET', KEYS[1], ARGV[2], 'PX', ttl)
redis.call('PEXPIRE', KEYS[2], ttl)
redis.call('PEXPIRE', KEYS[3], ttl)
if ARGV[4] ~= '' then
  redis.call('SET', KEYS[4], ARGV[4], 'PX', ttl)
else
  redis.call('PEXPIRE', KEYS[4], ttl)
end
if ARGV[5] ~= '' then
  redis.call('SET', KEYS[5], ARGV[5], 'PX', ttl)
end
return 1
