-- decoy: Head count's rank; at radio range 2 nobody counts more than two drones on their left, so a crowd all think they are third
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
