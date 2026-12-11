import { readFileSync } from 'node:fs';
import { join } from 'node:path';

test('the Sherpa ONNX patch defers registration and implementation work on Android', () => {
  const patch = readFileSync(
    join(__dirname, '../../patches/@siteed__sherpa-onnx.rn@1.3.1.patch'),
    'utf8',
  );
  expect(patch).toContain('+class SherpaOnnxPackage : BaseReactPackage()');
  expect(patch).toContain('-    override fun createNativeModules(');
  expect(patch).toContain(
    '+        if (name == SherpaOnnxModule.NAME) SherpaOnnxModule(reactContext) else null',
  );
  expect(patch).toContain('+                className = SherpaOnnxModule::class.java.name,');
  expect(patch).toContain('+                needsEagerInit = false,');
  expect(patch).toContain('+                isTurboModule = false,');
  expect(patch).toContain('-    private val implementation = SherpaOnnxImpl(reactContext)');
  expect(patch).toContain(
    '+    private val implementation by lazy { SherpaOnnxImpl(reactContext) }',
  );
});
