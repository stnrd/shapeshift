// shapeshift://pair?url=<ws-url>&token=<one-time token>
// The same data the QR code carries; on the simulator: xcrun simctl openurl booted "<link>".
// Parsed by the protocol package (through the runtime, as plugins get it): the Studio plugin parses
// a scanned code with the same function.
export { parsePairLink, type PairLink } from '@shapeshift/runtime';
