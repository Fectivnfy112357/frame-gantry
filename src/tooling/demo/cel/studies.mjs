export const people = {
  amber: { hair: 'tail', tone: 'umber', build: 1.06, stature: 0.98, palette: 'saffron' },
  jade: { hair: 'knot', tone: 'peach', build: 0.86, stature: 1.09, palette: 'lagoon' },
  dusk: { hair: 'crop', tone: 'honey', build: 1.29, stature: 0.89, palette: 'plum' }
}
export const settings = {
  dash: { pose: 'dash', setting: 'sunset', wind: 0.88, clothes: 'track' },
  balance: { pose: 'balance', setting: 'garden', wind: 0.38, clothes: 'silk' },
  stroll: { pose: 'stroll', setting: 'rain', wind: 0.72, clothes: 'coat' }
}
export const studies = {}
for (const [person, traits] of Object.entries(people))
  for (const [pose, action] of Object.entries(settings)) {
    studies[person + '-' + pose] = { ...traits, ...action, energy: 1, finish: 'print' }
  }
studies.clean = { ...studies['jade-balance'], finish: 'flat' }
studies.change = { ...studies['amber-dash'], clothes: 'coat' }
studies.cross = { ...studies['dusk-balance'], clothes: 'coat' }
studies.old = { ...studies['jade-stroll'], clothes: 'silk' }
studies.fold = { ...studies['jade-balance'], energy: 0.38 }
studies.slow = { ...studies['amber-dash'], energy: 0.25 }
studies.step = { ...studies['dusk-stroll'], energy: 0 }
