// tweetnacl-sealedbox-js ships no TypeScript types — minimal declaration for our use.
declare module 'tweetnacl-sealedbox-js' {
  export function seal(message: Uint8Array, destinationPublicKey: Uint8Array): Uint8Array
  export function open(sealedBox: Uint8Array, destinationPublicKey: Uint8Array, destinationSecretKey: Uint8Array): Uint8Array | null
}
