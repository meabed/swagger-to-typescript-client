const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}_$]+|_+(?=[\p{L}\p{N}])/u).filter(Boolean);
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const identifier = (name: string) => (/^[\p{L}_$]/u.test(name) ? name : `_${name}`);

/** `pet-status` and `pet_status` are `PetStatus`. */
export const pascalCase = (text: string) => identifier(wordsOf(text).map(upperFirst).join(''));

/** `repos/list-for-org` is `reposListForOrg`. */
export const camelCase = (text: string) => {
  const name = wordsOf(text).map(upperFirst).join('');
  return identifier(name.charAt(0).toLowerCase() + name.slice(1));
};

/** Gives every name once. A second `Pet` becomes `Pet2`. */
export function uniqueNames(reserved: string[] = []) {
  const taken = new Set(reserved);
  return (name: string) => {
    let unique = name;
    for (let count = 2; taken.has(unique); count++) unique = `${name}${count}`;
    taken.add(unique);
    return unique;
  };
}

export const isIdentifier = (name: string) => /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(name);

/** A property name, quoted when it needs to be. */
export const propertyKey = (name: string) => (isIdentifier(name) ? name : JSON.stringify(name));

export const indent = (text: string) => text.replace(/^(?=.)/gm, '  ');

/** Renders a JSDoc block, or nothing when it has no content. Ends with a line break. */
export function comment(lines: (string | false | undefined)[]): string {
  const text = lines
    .filter((line) => typeof line === 'string' && line.trim())
    .join('\n')
    .replaceAll('*/', '*\\/')
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => line.trimEnd());
  if (!text.join('')) return '';
  if (text.length === 1) return `/** ${text[0]} */\n`;
  return `/**\n${text.map((line) => (line ? ` * ${line}` : ' *')).join('\n')}\n */\n`;
}
