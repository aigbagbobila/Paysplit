import { Module } from '@nestjs/common';
import { OnboardingController, ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

@Module({
  controllers: [ProfileController, OnboardingController],
  providers: [ProfileService],
  exports: [ProfileService],
})
export class ProfileModule {}
