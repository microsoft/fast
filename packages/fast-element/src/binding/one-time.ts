import type { DOMPolicy } from "../dom-policy.js";
import type {
    Expression,
    ExpressionController,
    ExpressionObserver,
} from "../observation/observable.js";
import { makeSerializationNoop } from "../platform.js";
import { Binding } from "./binding.js";

class OneTimeObserver<TSource = any, TReturn = any, TParent = any>
    implements ExpressionObserver<TSource, TReturn, TParent>
{
    constructor(private readonly dataBinding: Binding<TSource, TReturn, TParent>) {}

    bind(controller: ExpressionController): TReturn {
        return this.dataBinding.evaluate(controller.source, controller.context);
    }
}

makeSerializationNoop(OneTimeObserver);

class OneTimeBinding<TSource = any, TReturn = any, TParent = any> extends Binding<
    TSource,
    TReturn,
    TParent
> {
    createObserver(): ExpressionObserver<TSource, TReturn, TParent> {
        // Callers store per-view state on the observer, so it can't be the
        // binding itself, which is shared by every view of a template.
        return new OneTimeObserver(this);
    }
}

makeSerializationNoop(OneTimeBinding);

/**
 * Creates a one time binding
 * @param expression - The binding to refresh when signaled.
 * @param policy - The security policy to associate with th binding.
 * @returns A binding configuration.
 * @public
 */
export function oneTime<T = any>(
    expression: Expression<T>,
    policy?: DOMPolicy,
): Binding<T> {
    return new OneTimeBinding(expression, policy);
}
