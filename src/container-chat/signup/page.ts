import { defineRegistry, type Spec } from '@json-render/svelte';
import { catalogFromSealed, type SealedComponent } from '../catalog/sealed-catalog';
import { comicComponents } from '../canvas/registry';
import SignUpForm from './SignUpForm.svelte';

/**
 * The sign-up page's own catalog. A visitor has no container yet, so there is no
 * sealed catalog to read, and SignUpForm stays out of the one chat views render from.
 */
const components: SealedComponent[] = [
  {
    name: 'Stack',
    description: 'Vertical group.',
    slots: ['default'],
    props_schema: { type: 'object', properties: { gap: { type: 'string', enum: ['sm', 'md', 'lg'] } }, required: ['gap'], additionalProperties: false }
  },
  {
    name: 'Heading',
    description: 'Page title.',
    props_schema: { type: 'object', properties: { text: { type: 'string' }, level: { type: 'string', enum: ['h1'] } }, required: ['text', 'level'], additionalProperties: false }
  },
  {
    name: 'Text',
    description: 'Body copy.',
    props_schema: { type: 'object', properties: { text: { type: 'string' }, variant: { type: 'string', enum: ['lead', 'muted'] } }, required: ['text'], additionalProperties: false }
  },
  {
    name: 'SignUpForm',
    description: 'Asks for an email address only, sends one magic link, and states whether this server stores the address.',
    props_schema: { type: 'object', properties: { label: { type: 'string' }, submit: { type: 'string' } }, required: ['label', 'submit'], additionalProperties: false }
  }
];

const { Stack, Heading, Text } = comicComponents;
export const { registry } = defineRegistry(catalogFromSealed(components), { components: { Stack, Heading, Text, SignUpForm } as never });

export const spec: Spec = {
  root: 'page',
  elements: {
    page: { type: 'Stack', props: { gap: 'md' }, children: ['title', 'intro', 'form'] },
    title: { type: 'Heading', props: { text: 'Sign up for 3tched', level: 'h1' }, children: [] },
    intro: { type: 'Text', props: { text: 'All we ask for is an email address, so we can send you a link.', variant: 'lead' }, children: [] },
    form: { type: 'SignUpForm', props: { label: 'Email address', submit: 'Email me the link' }, children: [] }
  }
};
