-- Out of the van
-- This is the code from the sunrise, and it is fine in Test 1, where the
-- drones stand in id order. Now try the other tests.
--
-- plan()[k] is the pixel for the drone on the k-th pad cell from the left.
-- The pad is row 0, from x = 3 to x = 12.

function step()
  local me = plan()[id()] -- TODO: id() is a name, not a place on the pad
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
