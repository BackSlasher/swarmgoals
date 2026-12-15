-- First light: reference solution.
-- Climb to the pixel's altitude, then slide sideways into it.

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
