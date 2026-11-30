/**
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

/**
 * Renders a Handlebars template WITHOUT eval / new Function.
 *
 * Handlebars.compile() generates JavaScript source and runs it with
 * new Function(), which a Content-Security-Policy without 'unsafe-eval'
 * blocks. Here the template is only parsed (Handlebars.parse builds an AST,
 * no code generation) and the AST is interpreted. Helpers are the ones
 * registered on the Handlebars instance (built-ins, just-handlebars-helpers,
 * handlebars-group-by, our own), called with the same options object
 * (fn / inverse / hash / data), so templates render as with compile().
 *
 * Partials and decorators are not supported (unused by our charts).
 */
import type { HelperDelegate } from 'handlebars';

type Hbs = typeof import('handlebars');
type Node = { type: string; [key: string]: any };
type Frame = Record<string, any>;

/** Scope of a running program: context stack, @data frame, block params. */
interface Scope {
  contexts: any[];
  data: Frame;
  blockParams: Record<string, any>[];
}

// Same rule as Handlebars 4.6+: only own properties, never the prototype
// (blocks __proto__ / constructor tricks in user templates).
const lookupProperty = (parent: any, name: string) => {
  if (parent === null || parent === undefined) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(Object(parent), name)
    ? parent[name]
    : undefined;
};

export function renderTemplate(
  Handlebars: Hbs,
  source: string,
  context: any,
): string {
  const { helpers } = Handlebars;
  const { escapeExpression, createFrame } = Handlebars.Utils as any;
  const ast = Handlebars.parse(source) as unknown as Node;

  const resolvePath = (path: Node, scope: Scope): any => {
    const parts: string[] = path.parts || [];
    if (path.data) {
      // @index, @key, @first, @last, @root, ../@index
      let frame = scope.data;
      for (let i = 0; i < (path.depth || 0); i += 1) {
        frame = frame?._parent;
      }
      return parts.reduce(lookupProperty, frame);
    }
    let base;
    let rest = parts;
    if (!path.depth && parts.length && !/^this\b|^\.\//.test(path.original)) {
      // block params ({{#each items as |item index|}}) win over the context
      const owner = [...scope.blockParams]
        .reverse()
        .find(bp => Object.prototype.hasOwnProperty.call(bp, parts[0]));
      if (owner) {
        base = owner[parts[0]];
        rest = parts.slice(1);
        return rest.reduce(lookupProperty, base);
      }
    }
    const index = scope.contexts.length - 1 - (path.depth || 0);
    base = scope.contexts[Math.max(index, 0)];
    return rest.reduce(lookupProperty, base);
  };

  // A path like {{foo}} or {{foo bar}} names a helper when it is a single
  // plain identifier (no this., no ../, no @) and such a helper exists.
  const helperName = (path: Node): string | undefined =>
    path.type === 'PathExpression' &&
    !path.data &&
    !path.depth &&
    path.parts.length === 1 &&
    !/^this\b|^\.\//.test(path.original) &&
    Object.prototype.hasOwnProperty.call(helpers, path.parts[0])
      ? path.parts[0]
      : undefined;

  let evaluate: (node: Node, scope: Scope) => any;

  const hashOf = (node: Node, scope: Scope) => {
    const hash: Record<string, any> = {};
    (node.hash?.pairs || []).forEach((pair: Node) => {
      hash[pair.key] = evaluate(pair.value, scope);
    });
    return hash;
  };

  const runProgram = (program: Node | undefined, scope: Scope): string =>
    program ? program.body.map((n: Node) => evaluate(n, scope)).join('') : '';

  // options.fn / options.inverse handed to helpers
  const blockFn = (program: Node | undefined, scope: Scope) => {
    const fn = (ctx: any, opts: { data?: Frame; blockParams?: any[] } = {}) => {
      if (!program) {
        return '';
      }
      const current = scope.contexts[scope.contexts.length - 1];
      // Handlebars 4 only adds a depth level when the context changes
      // ({{#if}} keeps ../ pointing at the same parent)
      const contexts =
        ctx === current ? scope.contexts : [...scope.contexts, ctx];
      const names: string[] = program.blockParams || [];
      const params: Record<string, any> = {};
      names.forEach((name, i) => {
        params[name] = opts.blockParams?.[i];
      });
      return runProgram(program, {
        contexts,
        data: opts.data || scope.data,
        blockParams: names.length
          ? [...scope.blockParams, params]
          : scope.blockParams,
      });
    };
    return fn;
  };

  const callHelper = (
    name: string,
    node: Node,
    scope: Scope,
    block?: Node,
  ): any => {
    const helper = helpers[name] as HelperDelegate;
    const params = (node.params || []).map((p: Node) => evaluate(p, scope));
    const options: Record<string, any> = {
      name,
      hash: hashOf(node, scope),
      data: scope.data,
      loc: node.loc,
      lookupProperty,
    };
    if (block) {
      options.fn = blockFn(block.program, scope);
      options.inverse = blockFn(block.inverse, scope);
    }
    return helper.call(
      scope.contexts[scope.contexts.length - 1],
      ...params,
      options,
    );
  };

  // value of {{expr}} / (expr): helper call or path lookup
  const valueOf = (node: Node, scope: Scope): any => {
    const name = helperName(node.path);
    if (name) {
      return callHelper(name, node, scope);
    }
    if ((node.params || []).length || (node.hash?.pairs || []).length) {
      // throws "Missing helper" like Handlebars (it checks the argument count)
      return callHelper('helperMissing', node, scope);
    }
    const value = evaluate(node.path, scope);
    return typeof value === 'function'
      ? value.call(scope.contexts[scope.contexts.length - 1])
      : value;
  };

  evaluate = (node: Node, scope: Scope): any => {
    switch (node.type) {
      case 'Program':
        return runProgram(node, scope);
      case 'ContentStatement':
        return node.value;
      case 'CommentStatement':
        return '';
      case 'MustacheStatement': {
        const value = valueOf(node, scope);
        return node.escaped
          ? escapeExpression(value)
          : (value ?? '').toString();
      }
      case 'SubExpression':
        return valueOf(node, scope);
      case 'BlockStatement': {
        const name = helperName(node.path);
        if (name) {
          return callHelper(name, node, scope, node);
        }
        // {{#value}}...{{/value}}: section over a value (blockHelperMissing)
        const value = evaluate(node.path, scope);
        return callHelper(
          'blockHelperMissing',
          {
            ...node,
            params: [{ type: 'Raw', value }],
            hash: undefined,
          },
          scope,
          node,
        );
      }
      case 'Raw':
        return node.value;
      case 'PathExpression':
        return resolvePath(node, scope);
      case 'StringLiteral':
      case 'NumberLiteral':
      case 'BooleanLiteral':
        return node.value;
      case 'UndefinedLiteral':
        return undefined;
      case 'NullLiteral':
        return null;
      default:
        throw new Error(`Unsupported template element: ${node.type}`);
    }
  };

  const data = createFrame({});
  data.root = context;
  return runProgram(ast, { contexts: [context], data, blockParams: [] });
}
