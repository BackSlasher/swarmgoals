-- decoy: plan()[id()] trusts the id as the place in line; on shuffled pads drones cross on the pad row and collide
function step()
  local me = plan()[id()]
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
