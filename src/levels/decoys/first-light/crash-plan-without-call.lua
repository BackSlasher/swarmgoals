-- decoy: indexes plan instead of calling plan(), a Lua runtime error that ends the run on tick 1
-- plan is a function: plan[id()] is an error, plan()[id()] is the pixel.

function step()
  local me = plan[id()]
  local x, y = pos()
  light(me.r, me.g, me.b)
  if y < me.y then move(0, 1) end
end
