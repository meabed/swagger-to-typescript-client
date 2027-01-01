import local from '../../generated/examples.json';
import type { Project } from './project';

export const EXAMPLES: (Project & { title: string })[] = [
  ...local,
  { title: 'Petstore (live API)', url: 'https://petstore3.swagger.io/api/v3/openapi.json' },
  {
    title: 'Train travel (live API)',
    url: 'https://raw.githubusercontent.com/bump-sh-examples/train-travel-api/main/openapi.yaml',
  },
];
