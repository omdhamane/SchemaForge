-- Quota reservation (data-model.md §4; FR-030 – FR-033): trims, checks and reserves in one step,
-- so concurrent requests of one user reserve at most the allowed number.
-- KEYS: 1 sbx:user:{owner}:active (set), 2 sbx:user:{owner}:started (zset, score ms),
--       3 sbx:queue:waiting (zset, score ms)
-- ARGV: 1 run ID, 2 now (ms), 3 unfinished limit, 4 hourly limit, 5 waiting limit
-- Returns: "ok", "user_active", "user_hourly <retryAfterSeconds>" or "busy".
-- A reserved run holds sbx:hold:{id} for 2 minutes until its record exists; an active or waiting
-- member with neither a record nor a hold was lost (its record expired), and is dropped.
local id, now = ARGV[1], tonumber(ARGV[2])
local unfinished, hourly, waiting = tonumber(ARGV[3]), tonumber(ARGV[4]), tonumber(ARGV[5])
local hour = 3600000

local function alive(member)
  return redis.call('EXISTS', 'sbx:run:' .. member) == 1 or redis.call('EXISTS', 'sbx:hold:' .. member) == 1
end

for _, member in ipairs(redis.call('SMEMBERS', KEYS[1])) do
  if not alive(member) then redis.call('SREM', KEYS[1], member) end
end
redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', now - hour)
redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', now - hour)
for _, member in ipairs(redis.call('ZRANGE', KEYS[3], 0, -1)) do
  if not alive(member) then redis.call('ZREM', KEYS[3], member) end
end

if redis.call('SCARD', KEYS[1]) >= unfinished then
  return 'user_active'
end
if redis.call('ZCARD', KEYS[2]) >= hourly then
  local oldest = redis.call('ZRANGE', KEYS[2], 0, 0, 'WITHSCORES')
  local retry = math.ceil((tonumber(oldest[2]) + hour - now) / 1000)
  return 'user_hourly ' .. retry
end
if redis.call('ZCARD', KEYS[3]) >= waiting then
  return 'busy'
end

redis.call('SET', 'sbx:hold:' .. id, '1', 'PX', 120000)
redis.call('SADD', KEYS[1], id)
redis.call('PEXPIRE', KEYS[1], hour)
redis.call('ZADD', KEYS[2], now, id)
redis.call('PEXPIRE', KEYS[2], hour)
redis.call('ZADD', KEYS[3], now, id)
return 'ok'
