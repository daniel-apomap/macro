-- KEYS[1] is the authoritative connection hash. The remaining keys are
-- entity indexes, and double as the corresponding fields in that hash.
local conn = KEYS[1]
local id = ARGV[1]
local ttl_ms = tonumber(ARGV[2])
local op = ARGV[3]

if op ~= "register" then
    local remaining = redis.call("PTTL", conn)
    if remaining <= 0 then
        return 0
    end
    if op == "track" then
        ttl_ms = remaining
    end
end

local time = redis.call("TIME")
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local deadline = now + ttl_ms
for i = 2, #KEYS do
    local index = KEYS[i]
    if op ~= "renew" or redis.call("HEXISTS", conn, index) == 1 then
        -- Keep hot indexes bounded under churn, and let idle indexes expire
        -- once their last lease expires. A shorter lease must not shorten
        -- the lifetime of other members already in the index.
        redis.call("ZREMRANGEBYSCORE", index, "-inf", now)
        redis.call("ZADD", index, deadline, id)
        if redis.call("PTTL", index) < ttl_ms then
            redis.call("PEXPIREAT", index, deadline)
        end
    end
end

if op ~= "renew" then
    redis.call("HSET", conn, KEYS[2], ARGV[4])
end
if op ~= "track" then
    redis.call("PEXPIREAT", conn, deadline)
end
return 1
