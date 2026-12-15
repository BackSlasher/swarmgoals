-- decoy: takes the first number heard from any drone on the left, often the one two places away, so two drones share a number
t = 0

function step()
  t = t + 1
  if not n then
    local seenLeft = false
    for _, o in ipairs(neighbors()) do
      if o.dx < 0 then
        seenLeft = true
        if o.data.n then n = o.data.n + 1; break end
      end
    end
    if not seenLeft then n = 1 end
  end
  broadcast("n", n)
  if t <= #plan() then return end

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
