import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { CredentialFields } from '../CredentialFields';

jest.mock('@/frontend/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
jest.mock('@test/cherry-ui/input', () => ({ Input: jest.requireActual('react-native').TextInput }));

test('only announces errors for fields rejected by validation, and clears them when corrected', async () => {
  const form = (invalidFields: string[]) => (
    <CredentialFields
      pluginId="feishu"
      fields={[
        { id: 'appId', secret: false, maxLength: 50 },
        { id: 'appSecret', secret: true, maxLength: 60 },
      ]}
      values={{}}
      disabled={false}
      invalidFields={new Set(invalidFields)}
      onChange={jest.fn()}
      onSubmit={jest.fn()}
    />
  );
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(form([]));
  });
  try {
    const rendered = () => JSON.stringify(view.toJSON());
    expect(rendered()).not.toContain('.error');
    await act(async () => view.update(form(['appId'])));
    expect(rendered()).toContain('fields.appId.error');
    expect(rendered()).not.toContain('fields.appSecret.error');
    await act(async () => view.update(form([])));
    expect(rendered()).not.toContain('.error');
  } finally {
    await act(async () => view.unmount());
  }
});
