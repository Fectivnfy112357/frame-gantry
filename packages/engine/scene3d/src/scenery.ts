import { groundCast, type GroundActor } from './character/index.ts'

export function createScenery(T: any) {
  return { crowd: (actors: GroundActor[]) => groundCast(T, actors) }
}
