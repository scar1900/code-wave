import { Component, type ReactNode } from "react";

type Props = {
  fallbackText: string;
  children: ReactNode;
};

type State = {
  hasError: boolean;
};

export class MessageRenderBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  override render() {
    if (this.state.hasError) {
      return <div className="message-plain">{this.props.fallbackText}</div>;
    }
    return this.props.children;
  }
}
