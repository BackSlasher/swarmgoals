-- Runaway script: step() never returns. The instruction budget must cut it off
-- every tick (or, in "yield" budget mode, suspend it and resume next tick)
-- while the rest of the simulation keeps running.

count = 0

function step()
  count = count + 1
  log("entering infinite loop, call " .. count)
  while true do end
end
