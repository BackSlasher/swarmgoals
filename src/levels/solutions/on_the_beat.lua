-- On the beat: reference solution.
--
-- Slots: every frame has one slot per pad column, so each drone takes the
-- slot in its own column and only ever moves forward or back. No two drones can
-- meet, whatever order they were loaded in.
--
-- Timing: "streak" counts how many ticks in a row this drone has been in
-- place, capped by its neighbours' streaks (a neighbour still on an earlier
-- frame counts as 0, one already on a later frame as done). So a streak of k
-- means everyone within k hops has been in place for a while. Once it is
-- longer than the hold plus the time news takes to cross the swarm, the
-- whole swarm has held the frame, and this drone moves on.

local frames = plan().frames
local NEED = plan().hold + #frames[1] + 2

frame = 1
streak = 0

local function mySlot(x)
  for _, s in ipairs(frames[frame]) do
    if s.x == x then return s end
  end
end

function step()
  local x, y = pos()
  local s = mySlot(x)
  local placed = y == s.y
  if placed then
    local low = NEED
    for _, n in ipairs(neighbors()) do
      local nf, v = n.data.f, n.data.s
      if nf == nil or nf < frame then
        v = 0
      elseif nf > frame then
        v = NEED
      end
      if v < low then low = v end
    end
    streak = math.min(NEED, low + 1)
  else
    streak = 0
  end
  broadcast("f", frame)
  broadcast("s", streak)

  if placed then
    light(s.r, s.g, s.b)
    status("frame " .. frame .. ", streak " .. streak)
    if streak >= NEED and frame < #frames then
      frame = frame + 1
    end
  else
    light(0, 0, 0)
    status("flying to frame " .. frame)
    if y < s.y then move(0, 1) else move(0, -1) end
  end
end
