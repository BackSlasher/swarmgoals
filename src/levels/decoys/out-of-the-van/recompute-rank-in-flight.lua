-- decoy: re-reads plan()[x - 2] every tick instead of once on the pad, so a drone that slides retargets mid-flight
function step()
  local x, y = pos()
  local me = plan()[x - 2]
  if not me then return end
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
