export interface DiscoveryProvider {
  readonly provider: string;
  read(limit: number): Promise<readonly unknown[]>;
}

export interface CompanyCandidate {
  slug: string;
  name: string;
  website?: string;
  careerUrl: string;
  provider: "greenhouse";
  board: string;
}
