-- decoy: the First light solution (fly out, then slide) with no turn-taking: drones from the two ends meet in the middle
-- This is the level's starter: it should crash, and the crash report names the drones.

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
