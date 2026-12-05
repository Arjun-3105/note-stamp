import hre from "hardhat";

/**
 * Deploy SkillNFT v2.
 *
 *   npx hardhat run scripts/deploy.js --network sepolia
 *
 * ADMIN_ADDRESS  (optional) account that can revoke, pause and manage roles.
 *                Use a hardware wallet or multisig in production.
 *                Defaults to the deployer.
 * MINTER_ADDRESS (optional) the server wallet that mints (PRIVATE_KEY's
 *                address). Defaults to the deployer.
 */
async function main() {
  const [deployer] = await hre.ethers.getSigners();
  const admin = process.env.ADMIN_ADDRESS || deployer.address;
  const minter = process.env.MINTER_ADDRESS || deployer.address;

  console.log("Deployer:", deployer.address);
  console.log("Admin:   ", admin);
  console.log("Minter:  ", minter);

  const SkillNFT = await hre.ethers.getContractFactory("SkillNFT");
  const skillNFT = await SkillNFT.deploy("LearnLoop Credential", "LLCRED", admin, minter);
  await skillNFT.waitForDeployment();

  const address = await skillNFT.getAddress();
  const { chainId } = await hre.ethers.provider.getNetwork();
  console.log("\nSkillNFT v2 deployed to:", address, "on chain", chainId.toString());
  console.log("\nSet these in your environment:");
  console.log(`  CONTRACT_ADDRESS=${address}`);
  console.log(`  NEXT_PUBLIC_CONTRACT_ADDRESS=${address}`);
  console.log(`  NEXT_PUBLIC_CHAIN_ID=${chainId.toString()}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
