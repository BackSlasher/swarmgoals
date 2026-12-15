-- Crossing paths
-- This is what worked for the sunrise: fly out, then slide across.
-- Run it once and watch what happens to the middle of the arc.
--
-- plan()[id()] is this drone's pixel: {x=, y=, r=, g=, b=}

function step()
  local me = plan()[id()]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if y < me.y then
    move(0, 1)
  elseif x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  end
end
