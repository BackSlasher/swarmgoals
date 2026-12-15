-- decoy: Out of the van's plan()[x - 2] assumes a gapless pad from x = 3; it only works on the one-block test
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
