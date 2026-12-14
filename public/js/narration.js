// Every line the narrator can say. Audio lives in audio/<id>.mp3, recorded with HeyGen Voice 1 Turbo
// (free) through OpenRouter: see tools/record_narration.py. If a clip is missing, the browser's own
// American English voice reads the line instead.
// Keep one entry per line in the form   id: "text",   (the recorder reads this file).
export const LINES = {
  title: "Break In. One house. One intruder. One homeowner. And the clock is already running.",
  lobby_wait: "Waiting for an opponent. Share the room code.",

  // setup phase
  setup_def: "You are the homeowner. You have a short window before they make their move. Bar the windows, barricade the doors, and set your traps. Do not forget the basement.",
  setup_def_tip: "Choose an item, then look at a window, a door, or the floor to place it. The valuables are marked on your map.",
  setup_int: "You are the intruder. The owner is fortifying the house right now. Keep your distance and case it from the street.",
  setup_int_tip: "Hold right click, or tap the binoculars, to look closer. Check the basement windows, the cellar door, and anything you can climb. Find the prize.",
  setup_30: "Thirty seconds until the break-in begins.",
  setup_10: "Ten seconds.",
  goal_spotted: "There it is. That's the prize.",
  budget_out: "You're out of money.",

  // break-in phase
  breakin_def: "Time's up. They're coming. Listen for noise and defend your home.",
  breakin_int: "Go time. Get inside, find the valuables, and get out before the police arrive.",
  entered_120: "The house has been breached. Police are on the way. Two minutes.",
  entered_180: "The house has been breached. Police are on the way. Three minutes.",
  entered_240: "The house has been breached. Police are on the way. Four minutes.",
  neighbor: "A neighbor saw something suspicious and called the police. Ninety seconds.",
  police_120: "Two minutes until the police arrive.",
  police_60: "One minute.",
  police_30: "Thirty seconds. The sirens are getting closer.",
  police_10: "Ten seconds.",

  // events
  power_off_int: "Power's cut. The house is dark.",
  power_off_def: "The power just went out. They're at the fuse box.",
  power_on: "Power restored.",
  bear_int: "Bear trap. You're pinned.",
  nails_int: "Nails. That's going to slow you down.",
  marbles_int: "Marbles. Watch your footing.",
  tripwire_int: "You tripped an alarm. The police are coming faster.",
  tripwire_def: "Tripwire triggered. You can see them now.",
  trap_def: "One of your traps just went off.",
  paint_int: "A paint can. You can't see.",
  paint_def: "The paint can dropped. They're blinded.",
  smash_def: "Glass breaking. They're getting in.",
  bars_def: "They're through the bars.",
  pry_def: "Someone is forcing a way in.",
  stun_def: "You've been knocked down. Get back up.",
  low_int: "You're badly hurt. Be careful.",
  low_def: "You're hurt. Stay on your feet.",
  decoy_int: "Decoy thrown. Let them chase the noise.",

  // results
  win_int_loot: "You've got the goods. Clean getaway.",
  lose_def_loot: "They took the valuables. The house has been robbed.",
  win_def_police: "The police have arrived. The house is safe.",
  lose_int_police: "The police have arrived. You're caught.",
  win_def_ko: "The intruder is down. You defended your home.",
  lose_int_ko: "You've been knocked out. The job is over.",
  win_forfeit: "Your opponent has left. You win by forfeit.",
};
