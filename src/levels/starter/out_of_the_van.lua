-- Out of the van
-- This is the code from the sunrise, and it is fine in Test 1, where the
-- drones stand in id order. Now try the other tests.
--
-- Code up here runs once per drone, when it loads, while it is still on the pad.
-- plan()[k] is the pixel for the drone on the k-th pad cell from the left.
-- The pad is row 0, from x = 3 to x = 12: x = 3 is cell 1, x = 4 is cell 2, ...

local me <const> = plan()[id()] -- TODO: id() is a name, not a place on the pad

function step()
  local x, y = pos()
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
