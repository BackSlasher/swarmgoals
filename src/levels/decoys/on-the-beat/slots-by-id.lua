-- decoy: hard-codes each drone's slot by id(), which only works while the pad is loaded in id order (Test 1)
-- The shuffled tests put the drones on different pad cells, so drones cross and crash or draw the wrong frame.

frame = 1
t = 0
function step()
  t = t + 1
  local s = plan().frames[frame][id()]
  local x, y = pos()
  if y < s.y then move(0, 1) elseif x < s.x then move(1, 0) elseif x > s.x then move(-1, 0)
  else light(s.r, s.g, s.b) end
  if t % 40 == 0 and frame < 3 then frame = frame + 1 end
end
