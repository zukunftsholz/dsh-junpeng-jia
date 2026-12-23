// Minimal chainable stand-in for @deepseek-ai/schemastery used only by pure-Node
// HOST tests that import lib/config.js to read DEFAULTS. It is not a validator;
// the real runtime validates the shipped Config schema.
function builder(kind) {
  const node = {
    kind,
    _default: undefined,
    default(value) { node._default = value; return node },
    volatile() { return node },
    min() { return node },
    max() { return node },
    step() { return node },
    required() { return node },
    description() { return node },
  }
  return node
}

const z = {
  object: (shape) => ({ kind: 'object', shape, default() { return this }, description() { return this } }),
  boolean: () => builder('boolean'),
  number: () => builder('number'),
  string: () => builder('string'),
  dict: () => builder('dict'),
}

export default z
