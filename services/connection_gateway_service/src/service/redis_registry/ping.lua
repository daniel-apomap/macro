-- Update only an entry that still exists. A miss lets the manager
-- retry the original tracking write, which requires a registered socket.
local existing = redis.call("HGET", KEYS[1], ARGV[1])
if not existing then
    return false
end
local ok, entry = pcall(cjson.decode, existing)
if not ok or type(entry) ~= "table" then
    return false
end
entry.last_ping = tonumber(ARGV[2])
local updated = cjson.encode(entry)
redis.call("HSET", KEYS[1], ARGV[1], updated)
return updated
