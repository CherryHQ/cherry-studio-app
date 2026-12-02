describe('MermaidRendererHost', () => {
  test('defers loading MermaidRendererPage until renderer becomes active', () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolated React copy matching module under test
      const { act, create } =
        require('react-test-renderer') as typeof import('react-test-renderer');
      let pageLoaded = false;
      let active = false;
      const listeners = new Set<() => void>();

      jest.doMock('../../utils/mermaidRenderer', () => ({
        mermaidRenderer: {
          isActive: () => active,
          subscribe: (listener: () => void) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
        },
      }));
      jest.doMock('../MermaidRendererPage', () => {
        pageLoaded = true;
        return {
          MermaidRendererPage: () => null,
        };
      });

      // eslint-disable-next-line @typescript-eslint/no-require-imports -- isolated module mock test
      const { MermaidRendererHost } =
        require('../MermaidRendererHost') as typeof import('../MermaidRendererHost');
      let renderer: ReturnType<typeof create> | undefined;
      act(() => {
        renderer = create(<MermaidRendererHost />);
      });

      expect(pageLoaded).toBe(false);

      act(() => {
        active = true;
        for (const listener of listeners) listener();
      });

      expect(pageLoaded).toBe(true);
      act(() => {
        renderer?.unmount();
      });
    });
  });
});
