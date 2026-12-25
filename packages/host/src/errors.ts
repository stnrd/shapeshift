/**
 * Why the host refused something it was asked to do. `code` is for programs, the message for people.
 * - busy: an agent turn, an undo or a project switch is running; try again later
 * - not-found: no such project, checkpoint or phone
 * - invalid: it makes no sense as asked (an empty name, a folder that isn't there)
 * - agent-failed: the coding agent isn't installed or didn't start
 */
export type HostErrorCode = 'busy' | 'not-found' | 'invalid' | 'agent-failed';

export class HostError extends Error {
  readonly code: HostErrorCode;
  constructor(code: HostErrorCode, message: string) {
    super(message);
    this.name = 'HostError';
    this.code = code;
  }
}
