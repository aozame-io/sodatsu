import shared from '@aozame/dev-tools/syncpack';

export default {
  ...shared,
  semverGroups: [
    {
      label: 'Najimu はアルファ版で、版が変わると部品の形も変わりうるので、確かめた版に決めておく',
      dependencies: ['@najimu/*'],
      dependencyTypes: ['prod'],
      range: '',
    },
    ...shared.semverGroups,
  ],
};
