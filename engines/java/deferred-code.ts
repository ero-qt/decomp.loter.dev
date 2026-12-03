import { FLAG_SKIP_ATTR_PARSE, type Node } from '@katana-project/asm';
import { type Attributable, type Attribute, readAttrs } from '@katana-project/asm/attr';
import { readAnnotationDefault, readAnnotations, readParameterAnnotations } from '@katana-project/asm/attr/annotation';
import { readBootstrapMethods } from '@katana-project/asm/attr/bsm';
import { readConstantValue } from '@katana-project/asm/attr/constant_value';
import { readEnclosingMethod } from '@katana-project/asm/attr/enclosing_method';
import { readInnerClasses } from '@katana-project/asm/attr/inner_classes';
import { readLocalVariableTable } from '@katana-project/asm/attr/lvt';
import { readRecord } from '@katana-project/asm/attr/record';
import { readSignature } from '@katana-project/asm/attr/signature';
import { wrap } from '@katana-project/asm/buffer';
import { readInsns } from '@katana-project/asm/insn';
import type { Pool } from '@katana-project/asm/pool';

// the bytes of an entry in a Code attribute's exception table (JVMS 4.7.3)
const exceptionEntrySize = 8;

// attribute's name -> the reader's function for it, for the attributes that the engine reads
const parsers: Record<string, (attribute: Attribute, pool: Pool) => Attribute> = {
    AnnotationDefault: readAnnotationDefault,
    BootstrapMethods: readBootstrapMethods,
    Code: deferCode,
    ConstantValue: readConstantValue,
    EnclosingMethod: readEnclosingMethod,
    InnerClasses: readInnerClasses,
    LocalVariableTable: readLocalVariableTable,
    LocalVariableTypeTable: readLocalVariableTable,
    Record: readRecord,
    RuntimeInvisibleAnnotations: readAnnotations,
    RuntimeInvisibleParameterAnnotations: readParameterAnnotations,
    RuntimeVisibleAnnotations: readAnnotations,
    RuntimeVisibleParameterAnnotations: readParameterAnnotations,
    Signature: readSignature,
};

// keeps an attribute that the reader can't parse as its bytes, like the reader's own parse of a class does
function parseAttributes(holder: Attributable, pool: Pool) {
    holder.attrs = holder.attrs.map(attribute => {
        try {
            return parsers[attribute.name?.string ?? '']?.(attribute, pool) ?? attribute;
        } catch {
            return attribute;
        }
    });
}

// gives a Code attribute its instructions and its own attributes, like the tables of locals, on their first read,
// because decoding each method's instructions takes most of the time of a class's read
function deferCode(attribute: Attribute, pool: Pool): Attribute {
    const buffer = wrap(attribute.data);
    // skips max_stack and max_locals, which are 2 bytes each
    buffer.offset += 4;
    const code = buffer.get(buffer.getUint32());
    const tableOffset = buffer.offset;
    let instructions: ReturnType<typeof readInsns> | undefined;
    let attributes: Attribute[] | undefined;

    return Object.defineProperties({ ...attribute }, {
        insns: {
            enumerable: true,
            get: () => (instructions ??= readInsns(code)),
        },
        attrs: {
            enumerable: true,
            get() {
                if (!attributes) {
                    buffer.offset = tableOffset;
                    const exceptionCount = buffer.getUint16();
                    buffer.offset += exceptionCount * exceptionEntrySize;
                    const holder = { attrs: readAttrs(buffer, pool, FLAG_SKIP_ATTR_PARSE) };
                    parseAttributes(holder, pool);
                    attributes = holder.attrs;
                }

                return attributes;
            },
        },
    });
}

/**
 * Parses the attributes that the engine reads of a class that the reader read with `FLAG_SKIP_ATTR_PARSE`. A method's
 * instructions and the attributes of its code only get decoded when something reads them.
 */
export function parseDeclarations(node: Node) {
    for (const holder of [node, ...node.fields, ...node.methods]) {
        parseAttributes(holder, node.pool);
    }
}
