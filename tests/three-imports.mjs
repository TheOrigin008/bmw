// Для Node 22.15+ используем те же локальные модули, что и importmap в игре.
import { registerHooks } from 'node:module';
registerHooks({
  resolve(id, context, next) {
    if (id === 'three' || id.startsWith('three/addons/')) {
      const file = id === 'three' ? 'three.module.js' : id.slice(6);
      return { url: new URL('../lib/' + file, import.meta.url).href, shortCircuit: true };
    }
    return next(id, context);
  },
});
