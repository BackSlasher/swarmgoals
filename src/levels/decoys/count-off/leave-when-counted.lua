-- decoy: sets off as soon as it knows its number and slides into a neighbour still waiting on the pad for its own
function step()
  if not n then
    local left
    for _, o in ipairs(neighbors()) do
      if o.dx < 0 and (not left or o.dx > left.dx) then left = o end
    end
    if not left then
      n = 1
    elseif left.data.n then
      n = left.data.n + 1
    end
  end
  broadcast("n", n)
  if not n then return end

  local me = plan()[n]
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
