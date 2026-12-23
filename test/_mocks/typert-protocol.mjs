// Minimal stand-in for @deepseek-ai/dsh-typert-protocol used only by pure-Node
// service integration tests. The real runtime supplies the actual class; the
// tests only need the constructor contract the Service relies on.
export class TypertRemoteService {
  constructor(ctx, serviceKey, options = {}) {
    this.ctx = ctx
    this.name = serviceKey
    this.typertRemote = {
      service: this,
      serviceKey,
      namespace: options.namespace ?? serviceKey,
    }
  }
}

export default { TypertRemoteService }
