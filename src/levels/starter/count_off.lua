-- Count off
-- This is Head count's code. With radios that reach two cells, nobody can
-- see more than two drones on their left. Run it and look at the ranks.
--
-- broadcast(key, value) is heard by your neighbours on the next tick:
-- they find it in n.data[key]. Say it again every tick you want it heard.
-- The plan has #plan() pixels, so you know how many drones there are.

t = 0

function step()
  t = t + 1
  local x, y = pos()
  if not rank then
    rank = 1
    for _, n in ipairs(neighbors()) do
      if n.dx < 0 then rank = rank + 1 end
    end
  end
  -- TODO: pass the count along the line, e.g. broadcast("n", rank)
  local me = plan()[rank]
  light(me.r, me.g, me.b)
  if x < me.x then
    move(1, 0)
  elseif x > me.x then
    move(-1, 0)
  elseif y < me.y then
    move(0, 1)
  end
end
