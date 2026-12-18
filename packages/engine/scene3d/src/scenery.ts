import { groundCast, type GroundActor } from './performers.ts'

export function createScenery(T: any) {
  return { crowd: (actors: GroundActor[]) => groundCast(T, actors) }
}
