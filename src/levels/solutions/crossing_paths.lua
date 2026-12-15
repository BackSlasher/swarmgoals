-- Crossing paths: reference solution.
-- Take turns. Drone n waits (n - 1) * GAP ticks, climbs to a travel lane
-- below the heart, slides along it to its pixel's column and climbs into the
-- pixel from below. GAP is long enough for a drone to get through the lane
-- before the next one enters it, and the show file lists upper pixels first,
-- so a climbing drone never meets a finished one.

local GAP = 8  -- ticks between launches
local LANE = 1 -- travel altitude, below every pixel

t = 0

function step()
  t = t + 1
  if t <= (id() - 1) * GAP then return end -- wait for my turn
  local me = plan()[id()]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if x ~= me.x and y < LANE then
    move(0, 1)
  elseif x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
