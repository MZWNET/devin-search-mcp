import process from 'node:process'
import { nonEmpty } from '../../shared/text.ts'
import { ProtobufWriter } from '../protobuf/writer.ts'

export const webSearchPath = '/exa.api_server_pb.ApiServerService/GetWebSearchResults'

const defaultAppVersion = '1.48.2'
const defaultLsVersion = '1.9544.35'

export function encodeMetadata(apiKey: string, userJwt?: string): ProtobufWriter {
  const writer = new ProtobufWriter()
    .string(1, 'windsurf')
    .string(2, nonEmpty(process.env.WS_APP_VER) ?? defaultAppVersion)
    .string(3, apiKey)
    .string(4, 'en')
    .string(5, process.platform)
    .string(7, nonEmpty(process.env.WS_LS_VER) ?? defaultLsVersion)
    .string(12, 'windsurf')
  if (userJwt !== undefined && userJwt.length > 0) writer.string(21, userJwt)
  return writer
}
