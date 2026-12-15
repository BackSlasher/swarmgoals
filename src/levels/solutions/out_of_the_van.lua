-- Out of the van: reference solution.
-- My pixel belongs to my pad cell, not my id: the pad starts at x = 3, so the
-- drone at x = 3 takes plan()[1]. Read it on the pad, before moving, and keep
-- it. Then slide along the pad row to the pixel's column and fly forward.
-- Drones keep their left-to-right order and every pixel has its own column,
-- so two sliding drones never want the same cell.

function step()
  local x, y = pos()
  me = me or plan()[x - 2]
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
