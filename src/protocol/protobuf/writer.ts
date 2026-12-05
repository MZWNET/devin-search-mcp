import { Buffer } from 'node:buffer'

export class ProtobufWriter {
  private readonly chunks: Buffer[] = []

  private rawVarint(value: number): Buffer {
    let v = value >>> 0
    const bytes: number[] = []
    while (v > 127) {
      bytes.push((v & 127) | 0x80)
      v >>>= 7
    }
    bytes.push(v)
    return Buffer.from(bytes)
  }

  private writeTag(field: number, wire: number): void {
    this.chunks.push(this.rawVarint((field << 3) | wire))
  }

  varint(field: number, value: number): this {
    this.writeTag(field, 0)
    this.chunks.push(this.rawVarint(value))
    return this
  }

  float32(field: number, value: number): this {
    this.writeTag(field, 5)
    const buf = Buffer.allocUnsafe(4)
    buf.writeFloatLE(value, 0)
    this.chunks.push(buf)
    return this
  }

  bytes(field: number, value: Uint8Array): this {
    this.writeTag(field, 2)
    this.chunks.push(this.rawVarint(value.length), Buffer.from(value))
    return this
  }

  string(field: number, value: string): this {
    return this.bytes(field, Buffer.from(value, 'utf8'))
  }

  message(field: number, writer: ProtobufWriter): this {
    return this.bytes(field, writer.build())
  }

  build(): Buffer {
    return Buffer.concat(this.chunks)
  }
}
