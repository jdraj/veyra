import { mpkMiniMk3Profile } from './akai-mpk-mini-mk3';
import { genericProfile } from './generic';
import type { DeviceProfile } from './types';

/** Known controllers, most specific first. The generic profile always matches last. */
export const PROFILES: DeviceProfile[] = [mpkMiniMk3Profile];

export function profileFor(portName: string): DeviceProfile {
  return PROFILES.find((p) => p.matches(portName)) ?? genericProfile;
}

export { genericProfile, mpkMiniMk3Profile };
export type { DeviceProfile };
