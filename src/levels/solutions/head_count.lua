-- Head count: reference solution.
-- Every drone can hear every other one, so my place in line is one more than
-- the number of drones to my left. Count once, on the pad, and keep the star.
-- Then slide along the pad row to the star's column and fly forward; the
-- left-to-right order never changes, so nobody gets in anybody's way.

function step()
  local x, y = pos()
  if not me then
    local rank = 1
    for _, n in ipairs(neighbors()) do
      if n.dx < 0 then rank = rank + 1 end
    end
    me = plan()[rank]
  end
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
