-- Crossing paths: reference solution.
-- Take turns. Drone n waits (n - 1) * GAP ticks, flies forward to a travel
-- lane between the pad and the heart, slides along it to its pixel's column
-- and flies forward into the pixel from the near side. GAP is long enough for
-- a drone to get through the lane before the next one enters it, and the show
-- file lists the farthest pixels first, so a drone on its way out never meets
-- a finished one.

local GAP = 8  -- ticks between launches
local LANE = 1 -- travel row, nearer the pad than every pixel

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
