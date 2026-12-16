-- Crossing paths
-- This is what worked for the sunrise: fly out, then slide across.
-- Run it once and watch what happens in the middle of the heart.
--
-- Code up here runs once per drone, when it loads.
-- step() runs every tick.

local me <const> = plan()[id()] -- my pixel: {x=, y=}
local GAP <const> = 8           -- ticks between one drone's launch and the next
local t = 0                     -- ticks so far: the same on every drone

function step()
  t = t + 1
  -- TODO: wait for your turn. Drone 1 goes first, then drone 2, ...

  local x, y = pos()
  if y < me.y then
    move(0, 1)
  elseif x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  end
end
