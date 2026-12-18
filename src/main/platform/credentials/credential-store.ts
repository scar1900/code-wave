export interface CredentialStore {
  savePassword(input: {
    service: string;
    account: string;
    password: string;
  }): Promise<void>;
  readPassword(input: {
    service: string;
    account: string;
  }): Promise<string | null>;
  deletePassword(input: { service: string; account: string }): Promise<void>;
}
