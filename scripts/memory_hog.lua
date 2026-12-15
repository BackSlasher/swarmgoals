-- Unbounded allocation in step(): the per-drone memory cap must stop it
-- cleanly (the drone dies, the rest of the simulation keeps running).

hoard = {}

function step()
  local i = 0
  while true do
    i = i + 1
    hoard[#hoard + 1] = string.rep("x", 1024) .. i
  end
end
