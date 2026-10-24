# Keep submitted source, official test inputs/oracles and credentials out of logs.
Rails.application.config.filter_parameters += [
  :password, :source_code, :stdin, :expected_output, :additional_files,
  :stdout, :stderr, :compile_output, :token, :authn_token, :authz_token
]
Rails.application.config.after_initialize do
  Rails.logger.level = Logger::INFO
  ActiveRecord::Base.logger.level = Logger::INFO if ActiveRecord::Base.logger
end
