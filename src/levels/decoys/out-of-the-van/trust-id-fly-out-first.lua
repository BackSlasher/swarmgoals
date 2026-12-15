-- decoy: 1-1's route (forward, then sideways) with plan()[id()]; on shuffled pads drones cross in the air and collide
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
