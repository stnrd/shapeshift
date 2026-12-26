export default function codegenNativeCommands({ supportedCommands }) {
  const out = {}
  for (const c of supportedCommands) out[c] = () => {}
  return out
}
