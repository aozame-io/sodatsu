/** どの見本も、本物の画面と同じ囲みの中に置く。 */
import '@najimu/ui/styles.css';
import '@najimu/charts/styles.css';
import '@najimu/dashboard/styles/dashboard.css';
import '@najimu/dashboard/styles/eventTimeline.css';
import '../src/client/app.css';
import './catalog.css';
import type { Preview } from '@soroe/soroe';

import { type Sample, SCREENS } from './sample.ts';
import { Stage } from './stage.tsx';

const isSample = (value: unknown): value is Sample => typeof value === 'string' && value in SCREENS;

const preview: Preview = {
  tags: ['autodocs'],
  globalTypes: {
    theme: {
      description: '明るさ',
      toolbar: {
        title: '明るさ',
        items: [
          { value: 'light', title: '明るい' },
          { value: 'dark', title: '暗い' },
        ],
      },
    },
  },
  initialGlobals: { theme: 'light' },
  decorators: [
    (Story, { globals, parameters }) => {
      const { sample } = parameters;
      return (
        <Stage
          theme={globals['theme'] === 'dark' ? 'dark' : 'light'}
          sample={isSample(sample) ? sample : 'one'}
        >
          <Story />
        </Stage>
      );
    },
  ],
};
export default preview;
